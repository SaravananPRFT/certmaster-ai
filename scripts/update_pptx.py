"""
Update CertMasterAI_UI_Walkthrough_v1.pptx with new screenshots.
Works directly at the ZIP level to avoid python-pptx image-part deduplication,
which causes all slides sharing an identical image to update together.
"""
import io
import re
import zipfile
import shutil
from pathlib import Path
from xml.etree import ElementTree as ET

BASE = Path(__file__).parent.parent
PPTX_PATH = BASE / "CertMasterAI_UI_Walkthrough_v1.pptx"
SCREENSHOTS = BASE / "screenshots"

# Map: PPT slide index (1-based) -> screenshot filename
SLIDE_SCREENSHOT_MAP = {
    7:  "05_exam_player.png",
    8:  "06_explanation_panel.png",
    9:  "07_result_screen.png",
    11: "09_assistant.png",
    12: "10_planner_config.png",
    13: "11_planner_plan.png",
}

# Namespaces used in OOXML
NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}
IMAGE_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image"


def get_slide_image_rId(slide_xml_bytes: bytes) -> str | None:
    """Extract the rId for the first picture blip in a slide XML."""
    root = ET.fromstring(slide_xml_bytes)
    for blip in root.iter("{http://schemas.openxmlformats.org/drawingml/2006/main}blip"):
        r_embed = blip.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
        if r_embed:
            return r_embed
    return None


def get_image_target(rels_xml_bytes: bytes, r_id: str) -> str | None:
    """Find the Target path for a given rId in a .rels file."""
    root = ET.fromstring(rels_xml_bytes)
    for rel in root:
        if rel.get("Id") == r_id and rel.get("Type") == IMAGE_REL_TYPE:
            return rel.get("Target")
    return None


def update_rels_target(rels_xml_bytes: bytes, r_id: str, new_target: str) -> bytes:
    """Update the Target for a specific rId in a .rels XML."""
    root = ET.fromstring(rels_xml_bytes)
    changed = False
    for rel in root:
        if rel.get("Id") == r_id and rel.get("Type") == IMAGE_REL_TYPE:
            rel.set("Target", new_target)
            changed = True
    if not changed:
        raise ValueError(f"rId {r_id!r} not found in .rels")
    ET.register_namespace("", "http://schemas.openxmlformats.org/package/2006/relationships")
    buf = io.BytesIO()
    tree = ET.ElementTree(root)
    tree.write(buf, xml_declaration=True, encoding="UTF-8")
    return buf.getvalue()


def next_free_media_name(existing_names: set, prefix="slide_image", ext=".png") -> str:
    """Return ppt/media/<name> not already in the archive."""
    i = 100
    while True:
        candidate = f"ppt/media/{prefix}_{i}{ext}"
        if candidate not in existing_names:
            return candidate
        i += 1


def main():
    backup = PPTX_PATH.with_suffix(".pptx.bak")
    shutil.copy2(PPTX_PATH, backup)
    print(f"  Backup saved: {backup.name}")

    # Read original PPTX into memory
    original_bytes = PPTX_PATH.read_bytes()
    existing_names: set[str] = set()

    with zipfile.ZipFile(io.BytesIO(original_bytes)) as zin:
        existing_names = set(zin.namelist())

    # Build output in memory
    out_buf = io.BytesIO()
    updated_slides: list[int] = []

    with zipfile.ZipFile(io.BytesIO(original_bytes)) as zin, \
         zipfile.ZipFile(out_buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:

        # Keep track of files we'll write ourselves
        overrides: dict[str, bytes] = {}

        for slide_num, screenshot_name in SLIDE_SCREENSHOT_MAP.items():
            img_path = SCREENSHOTS / screenshot_name
            if not img_path.exists():
                print(f"  SKIP slide {slide_num}: {screenshot_name} not found")
                continue

            new_bytes = img_path.read_bytes()
            slide_key = f"ppt/slides/slide{slide_num}.xml"
            rels_key = f"ppt/slides/_rels/slide{slide_num}.xml.rels"

            if slide_key not in existing_names:
                print(f"  SKIP slide {slide_num}: {slide_key} not in archive")
                continue
            if rels_key not in existing_names:
                print(f"  SKIP slide {slide_num}: {rels_key} not in archive")
                continue

            slide_xml = zin.read(slide_key)
            rels_xml = zin.read(rels_key)

            r_id = get_slide_image_rId(slide_xml)
            if not r_id:
                print(f"  SKIP slide {slide_num}: no picture blip found")
                continue

            old_target = get_image_target(rels_xml, r_id)
            if not old_target:
                print(f"  SKIP slide {slide_num}: rId {r_id} not in rels")
                continue

            # Add a new media entry with a unique name
            all_names = existing_names | set(overrides.keys())
            new_media_path = next_free_media_name(all_names)
            overrides[new_media_path] = new_bytes
            existing_names.add(new_media_path)

            # Compute relative target from ppt/slides/ to ppt/media/
            new_target = "../media/" + new_media_path.split("/")[-1]

            # Update the rels file for this slide
            updated_rels = update_rels_target(rels_xml, r_id, new_target)
            overrides[rels_key] = updated_rels

            print(f"  [OK] Slide {slide_num} -> {new_media_path.split('/')[-1]} ({len(new_bytes):,} bytes)")
            updated_slides.append(slide_num)

        # Write all entries to the new ZIP
        for name in zin.namelist():
            if name in overrides:
                zout.writestr(name, overrides[name])
                overrides.pop(name)
            else:
                zout.writestr(name, zin.read(name))

        # Write any new media entries not originally in the archive
        for name, data in overrides.items():
            zout.writestr(name, data)

    if updated_slides:
        PPTX_PATH.write_bytes(out_buf.getvalue())
        print(f"\n[DONE] Saved {PPTX_PATH.name} — {len(updated_slides)} slides updated: {updated_slides}")
    else:
        print("\n[WARN] No slides were updated.")


if __name__ == "__main__":
    main()
